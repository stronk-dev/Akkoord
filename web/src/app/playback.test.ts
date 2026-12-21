import { test } from 'node:test';
import assert from 'node:assert/strict';
import { capturePlayback, claimPlayback, playbackOwner } from './playback.ts';

test('one transport releases the previous player and ignores stale cleanup', () => {
  const stopped: string[] = [];
  const first = claimPlayback('recording', () => stopped.push('track 1'));
  const second = claimPlayback('recording', () => stopped.push('track 2'));
  first();
  assert.equal(playbackOwner(), 'recording');
  const fold = claimPlayback('follow', () => { fold(); stopped.push('follow') });
  second();
  assert.equal(playbackOwner(), 'follow');
  const video = claimPlayback('video', () => stopped.push('video'));
  assert.equal(playbackOwner(), 'video');
  video();
  assert.deepEqual(stopped, ['track 2', 'follow']);
  assert.equal(playbackOwner(), undefined);
});

test('consent to pause one local source never applies to a replacement',()=>{
  const stopped:string[]=[];
  claimPlayback('video',()=>stopped.push('first'));
  const offered=capturePlayback()!;
  const finish=claimPlayback('video',()=>stopped.push('second'));
  assert.ok(!offered.current());
  offered.stop();
  assert.deepEqual(stopped,[]);
  capturePlayback()!.stop();
  assert.deepEqual(stopped,['second']);
  finish();
  assert.equal(capturePlayback(),undefined);
});
