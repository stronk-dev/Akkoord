import assert from 'node:assert/strict';
import test from 'node:test';
import { premiereVideo } from './premierevideo.ts';

class Player extends EventTarget {
  currentTime = 0;
  readyState = 4;
  plays = 0;
  async play() { this.plays++; this.dispatchEvent(new Event('playing')) }
}

test('late join, delayed edge, independent start and catch-up use one player', async () => {
  const v = new Player();
  let time: number | null = 32;
  const sync = premiereVideo(v as unknown as HTMLVideoElement, () => time);
  await sync.start();
  assert.equal(v.currentTime,32);
  time = 35;
  v.dispatchEvent(new Event('playing'));
  assert.equal(v.currentTime,35);
  await sync.start(true);
  assert.equal(v.currentTime,0);
  v.currentTime = 2;
  v.dispatchEvent(new Event('playing'));
  assert.equal(v.currentTime,2);
  time = 39;
  await sync.start();
  assert.equal(v.currentTime,39);
  v.currentTime=12;
  v.dispatchEvent(new Event('seeking'));
  v.dispatchEvent(new Event('playing'));
  assert.equal(v.currentTime,12);
  time = null;
  await sync.start();
  assert.equal(v.plays,3);
  assert.equal(v.currentTime,12);
});

test('native controls can join and releasing the player stops clock adjustments', async () => {
  const v = new Player();
  const sync = premiereVideo(v as unknown as HTMLVideoElement, () => 6);
  await v.play();
  assert.equal(v.currentTime,6);
  v.currentTime=5.8;
  await v.play();
  assert.equal(v.currentTime,5.8);
  sync.close();
  v.currentTime=0;
  await v.play();
  assert.equal(v.currentTime,0);
});
