// Separate worklet realm. No network, DOM, allocations in process or file decoding.
import { PitchShift } from '../music/pitchshift.ts';
declare class AudioWorkletProcessor { port: MessagePort }
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void;
class PitchProcessor extends AudioWorkletProcessor {
  private engine = new PitchShift();
  private alive = true;
  constructor() {
    super();
    this.port.onmessage = ({ data }) => {
      if (data === null) this.alive = false;
      else if (data === 'reset') this.engine.reset();
      else if (Number.isFinite(data)) this.engine.set(data);
    };
  }
  process(inputs: Float32Array[][], outputs: Float32Array[][]) {
    if (this.alive && outputs[0]?.length) this.engine.process(inputs[0], outputs[0]);
    return this.alive;
  }
}
registerProcessor('akkoord-pitch', PitchProcessor);
