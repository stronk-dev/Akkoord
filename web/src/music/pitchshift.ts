// Fixed-duration, two-grain overlap-add pitch shift. The input and output
// clocks advance one frame each. Resampling within the grains changes pitch.
// Choose the next overlap near a fixed delay by matching the old signal so
// sustained notes don't beat at the hop frequency. Stereo shares one splice.
const HOP = 512, SIZE = 8192, MASK = SIZE - 1, SEARCH = 672;
export const PITCH_DELAY = 2304;
export const pitchRatio = (cents: number) => 2 ** (Math.max(-1300, Math.min(1300, cents)) / 1200);

function sample(data: Float32Array, index: number) {
  const i = Math.floor(index);
  const a = data[i & MASK];
  return a + (data[(i+1) & MASK] - a) * (index - i);
}

export class PitchShift {
  private left = new Float32Array(SIZE);
  private right = new Float32Array(SIZE);
  private window = new Float32Array(HOP);
  private overlap = new Float32Array(64);
  private write = 0;
  private first = -PITCH_DELAY;
  private second = -PITCH_DELAY;
  private ratio = 1;

  constructor() {
    for (let i=0; i<HOP; i++) this.window[i] = (1 - Math.cos(Math.PI * i / HOP)) / 2;
  }
  set(cents: number) { this.ratio = pitchRatio(cents) }
  reset() {
    this.left.fill(0); this.right.fill(0);
    this.write = 0;
    this.first = this.second = -PITCH_DELAY;
  }
  private cost(channel: Float32Array, index: number) {
    let sum = 0;
    for (let i=0; i<this.overlap.length; i++) {
      const d = channel[(index + i*4) & MASK] - this.overlap[i];
      sum += d*d;
    }
    return sum;
  }
  private splice() {
    const center = this.write - PITCH_DELAY;
    let left = 0, right = 0;
    for (let i=0; i<256; i+=8) {
      left += Math.abs(sample(this.left, this.first+i));
      right += Math.abs(sample(this.right, this.first+i));
    }
    if (left + right < 1e-5) return center;
    const channel = left >= right ? this.left : this.right;
    for (let i=0; i<this.overlap.length; i++) this.overlap[i] = sample(channel, this.first+i*4);
    let at = center, best = this.cost(channel, center);
    for (let d=-SEARCH; d<=SEARCH; d+=4) {
      const score = this.cost(channel, center+d);
      if (score < best) { at = center+d; best = score }
    }
    const coarse = at;
    for (let d=-3; d<=3; d++) {
      const score = this.cost(channel, coarse+d);
      if (score < best) { at = coarse+d; best = score }
    }
    // A sub-sample correction avoids quantising fine tuning to whole frames.
    const before = this.cost(channel, at-1), after = this.cost(channel, at+1);
    const curvature = before + after - 2*best;
    return at + (curvature > 1e-12 ? Math.max(-.5, Math.min(.5, (before-after)/(2*curvature))) : 0);
  }
  process(input: Float32Array[], output: Float32Array[]) {
    const l = input[0], r = input[1] ?? l;
    for (let i=0; i<output[0].length; i++) {
      const k = this.write & MASK, phase = this.write & (HOP-1);
      this.left[k] = l?.[i] ?? 0; this.right[k] = r?.[i] ?? 0;
      if (!phase) {
        this.first = this.second;
        this.second = this.splice();
      }
      const w = this.window[phase];
      output[0][i] = sample(this.left,this.first)*(1-w) + sample(this.left,this.second)*w;
      if (output[1]) output[1][i] = sample(this.right,this.first)*(1-w) + sample(this.right,this.second)*w;
      this.first += this.ratio;
      this.second += this.ratio;
      this.write++;
    }
  }
}
