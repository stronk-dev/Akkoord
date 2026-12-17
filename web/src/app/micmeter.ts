// Input levels are in dB relative to digital full scale. A device reporting
// two channels may feed exactly the same samples to both of them.
export interface Level { level: number; peak: number; db: number }
export interface MeterReading {
  left: Level; right?: Level;
  signal: 'quiet' | 'mono' | 'same' | 'different' | 'single';
  clipped: boolean;
}

const db = (v: number) => 20 * Math.log10(Math.max(1e-6, v));
const bar = (value: number) => Math.min(1, Math.max(0, (value + 60) / 60));

function channel() {
  let peak = -120, until = 0;
  return (rms: number, max: number, now: number): Level => {
    const next = db(max);
    if (next >= peak || now >= until) {
      peak = next;
      until = now + 1200;
    }
    return { level: bar(db(rms)), peak: bar(peak), db: Math.round(peak) };
  };
}

export function meter() {
  const left = channel(), right = channel();
  let clipUntil = 0;
  return (a: Float32Array, b: Float32Array | undefined, now: number): MeterReading => {
    let sl = 0, sr = 0, difference = 0, pl = 0, pr = 0;
    const n = Math.min(a.length, b?.length ?? a.length);
    for (let i = 0; i < n; i++) {
      const l = a[i], r = b?.[i] ?? 0;
      pl = Math.max(pl, Math.abs(l)); pr = Math.max(pr, Math.abs(r));
      sl += l*l; sr += r*r; difference += (l-r)*(l-r);
    }
    if (Math.max(pl, pr) >= .99) clipUntil = now + 2500;
    const l = Math.sqrt(sl / (n || 1)), r = Math.sqrt(sr / (n || 1));
    const signal = Math.max(l, r) < .001 ? 'quiet' : !b ? 'mono'
      : Math.min(l, r) < .001 ? 'single'
      : difference <= (sl + sr) * .0001 ? 'same' : 'different';
    return { left: left(l, pl, now), right: b && right(r, pr, now), signal, clipped: now < clipUntil };
  };
}

// Read-only taps. No route from the microphone to the loudspeaker. Keep the
// source's other connections (e.g. the live chapter analyser) intact on exit.
export function attachMeter(source: MediaStreamAudioSourceNode, channels: number | undefined, update: (reading: MeterReading) => void) {
  const split = source.context.createChannelSplitter(2);
  source.connect(split);
  const analysers = Array.from({length: channels === 1 ? 1 : 2}, (_, i) => {
    const node = source.context.createAnalyser();
    node.fftSize = 4096;
    split.connect(node, i);
    return { node, values:new Float32Array(node.fftSize) };
  });
  const read = meter();
  let frame = 0, last = -Infinity;
  function tick(now: number) {
    frame = requestAnimationFrame(tick);
    if (now - last < 45) return;
    last = now;
    for (const {node, values} of analysers) node.getFloatTimeDomainData(values);
    // Without a reported channel count expose a second meter only after
    // observing a signal on that output. A silent splitter output proves nothing.
    const extra = analysers[1]?.values;
    if (!channels && extra?.some(v => Math.abs(v) > .001)) channels = 2;
    update(read(analysers[0].values, channels ? extra : undefined, now));
  }
  frame = requestAnimationFrame(tick);
  return () => {
    cancelAnimationFrame(frame);
    source.disconnect(split);
    split.disconnect();
  };
}
