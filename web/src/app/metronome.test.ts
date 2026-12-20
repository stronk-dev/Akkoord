import test from 'node:test';
import assert from 'node:assert/strict';
import { audio, onBeat, outputDelay, visualTrack } from './metronome.ts';

test('visual beats wait for the output and queued pulses vanish on pause', t => {
  t.mock.timers.enable({apis:['setTimeout']});
  assert.equal(outputDelay(), null);
  const a = {state:'running',currentTime:0,baseLatency:0.005,outputLatency:0.015,
    createGain:()=>({gain:{},connect(){}})};
  Object.assign(globalThis, {AudioContext:class {constructor(){return a}},window:globalThis,document:{hidden:false}});
  t.after(()=>{
    onBeat(undefined);
    for(const k of ['AudioContext','window','document']) Reflect.deleteProperty(globalThis,k);
  });
  audio();
  assert.equal(outputDelay(), 20);
  const shown:number[]=[];
  onBeat(note=>shown.push(note?.beat ?? -1));
  const track=visualTrack(), meter={beats:6,unit:8};
  track.add(0.08,{beat:0,accent:true,meter});
  track.add(0.48,{beat:1,accent:false,meter});
  t.mock.timers.tick(99);
  assert.deepEqual(shown,[]);
  t.mock.timers.tick(1);
  assert.deepEqual(shown,[0]);
  track.stop();
  t.mock.timers.tick(3000);
  assert.deepEqual(shown,[0,-1]);
  a.outputLatency=NaN;
  assert.equal(outputDelay(),null);
});
