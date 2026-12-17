import test from 'node:test';
import assert from 'node:assert/strict';
import { PitchShift, PITCH_DELAY, pitchRatio } from './pitchshift.ts';

for (const cents of [-1200, -200, -32, 27, 300, 1200]) {
  test('pitch shift ' + cents + ' cents with one output frame per input frame', () => {
    const dsp = new PitchShift();
    dsp.set(cents);
    const rate = 48000, input = new Float32Array(128), output = new Float32Array(128), right = new Float32Array(128);
    let prev = 0, first = -1, last = -1, crossings = 0;
    for (let j=0; j<rate; j+=128) {
      for (let i=0; i<128; i++) input[i] = Math.sin((j+i)*2*Math.PI*440/rate);
      dsp.process([input],[output,right]);
      for (let i=0; i<128; i++) {
        const y = output[i];
        assert.equal(y,right[i]);
        if (j+i > PITCH_DELAY*2 && prev <= 0 && y > 0) {
          last = j+i-y/(y-prev);
          if (!crossings++) first = last;
        }
        prev = y;
      }
    }
    const hz = (crossings-1)*rate/(last-first);
    assert.ok(Math.abs(1200*Math.log2(hz/(440*pitchRatio(cents)))) < 4, String(hz));
    dsp.reset();
    dsp.process([], [output,right]);
    assert.ok(output.every(v => v===0));
  });
}
