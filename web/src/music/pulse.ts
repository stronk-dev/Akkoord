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
        // Small fluctuations between adjacent windows of a sustained bass
        // note can otherwise look like a steady drum pattern.
        this.onset.push(energy>this.previous*1.15 ? energy-this.previous : 0);
        this.previous=energy;
        this.sum=this.n=0;
      }
    }
  }
  finish():Pulse | undefined {
    const x=this.onset;
    if (x.length<64*6) return;
    const best=periodOf(x);
    if (!best) return;
    const {bpm,period}=best;
    // One beat grid is misleading when different passages have distinct
    // pulses. Leave changes unsnapped if stable windows disagree.
    const windows=Math.floor(x.length/(64*12));
    let agree=0, disagree=0;
    for (let i=0;windows>=2 && i<windows;i++) {
      const local=periodOf(x.slice(i*x.length/windows,(i+1)*x.length/windows));
      if (!local) continue;
      const ratio=local.bpm/bpm;
      if ([.5,1,2].some(r=>Math.abs(ratio/r-1)<.045)) agree++;
      else disagree++;
    }
    if (disagree && disagree*2>=agree) return;
    const lag=Math.round(period), phase=new Float64Array(lag);
    for (let i=0;i<x.length;i++) phase[Math.round(i*bpm*lag/3840)%lag]+=x[i];
    return {bpm,phase:phase.indexOf(Math.max(...phase))/lag*60/bpm};
  }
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
