import { test } from 'node:test';
import assert from 'node:assert/strict';
import { videoPlayback } from './videoplay.ts';

const progressive = '/api/media/12/file?v=z';
const result = () => ({ via: 'frameworks', hls: 'https://playback.test/hls/index.m3u8', token: 'grant', expires: Math.floor(Date.now()/1000)+300 });

class Player extends EventTarget {
  currentTime = 0;
  src = progressive;
  paused = true;
  ended = false;
  isConnected = true;
  dataset: Record<string,string> = {};
  crossOrigin = '';
  onloadedmetadata: (()=>void) | null = null;
  canPlayType() { return 'maybe' }
  closest() { return null }
  removeAttribute(name:string) { if (name==='crossorigin') this.crossOrigin = '' }
  load() { this.paused = true; this.currentTime = 0 }
  async play() { this.paused = false; this.dispatchEvent(new Event('play')) }
  open(resolve: Parameters<typeof videoPlayback>[2] = async () => result()) {
    videoPlayback(this as unknown as HTMLVideoElement, '/api/video/12/play', resolve);
  }
}

test('no lookup before play or without native support, and no restart on local playback',async () => {
  let calls = 0;
  const resolve = async () => { calls++; return {via:'akkoord'} };
  const mp4 = new Player();
  mp4.canPlayType = () => '';
  mp4.open(resolve);
  await mp4.play();
  const p = new Player();
  p.open(resolve);
  assert.equal(calls,0);
  p.currentTime = 17;
  await p.play();
  await p.play();
  assert.equal(calls,1);
  assert.equal(p.src,progressive);
  assert.equal(p.currentTime,17);
});

test('native edge playback keeps position, and one error returns to the selected local quality',async () => {
  const p = new Player();
  p.open();
  let errors=0;
  p.addEventListener('error',()=>errors++);
  p.currentTime=8.5;
  await p.play();
  assert.equal(p.src,'https://playback.test/hls/index.m3u8?fwjwt=grant');
  assert.equal(p.crossOrigin,'anonymous');
  p.onloadedmetadata!();
  assert.equal(p.currentTime,8.5);
  p.currentTime = 44;
  p.dispatchEvent(new Event('timeupdate'));
  p.dispatchEvent(new Event('error'));
  assert.equal(errors,0);
  assert.equal(p.src,progressive);
  assert.equal(p.crossOrigin,'');
  p.onloadedmetadata!();
  assert.equal(p.currentTime,44);
  assert.equal(p.paused,false);
  p.dispatchEvent(new Event('error'));
  assert.equal(errors,1,'local 480p fallback keeps its own one-shot error');
});

test('a stall times out once, a brief wait and a deliberate pause do not',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const p=new Player();
  p.open();
  await p.play();
  p.onloadedmetadata!();
  p.dispatchEvent(new Event('playing'));
  p.dispatchEvent(new Event('waiting'));
  t.mock.timers.tick(1000);
  p.dispatchEvent(new Event('playing'));
  t.mock.timers.tick(5000);
  assert.ok(p.dataset.adaptive);
  p.dispatchEvent(new Event('waiting'));
  p.paused=true; p.dispatchEvent(new Event('pause'));
  t.mock.timers.tick(5000);
  assert.ok(p.dataset.adaptive);
  await p.play();
  p.dispatchEvent(new Event('playing'));
  p.currentTime=74;
  p.dispatchEvent(new Event('stalled'));
  t.mock.timers.tick(5000);
  p.onloadedmetadata!();
  assert.equal(p.src,progressive);
  assert.equal(p.currentTime,74);
});

test('late, invalid and expired grants cannot redirect playback',async () => {
  for (const reason of ['pause','removed','expired','unsafe']) {
    const p=new Player();
    p.open(async () => {
      if(reason==='pause')p.paused=true;
      if(reason==='removed')p.isConnected=false;
      const r=result();
      if(reason==='expired')r.expires=1;
      if(reason==='unsafe')r.hls='http://wrong.test';
      return r;
    });
    await p.play();
    assert.equal(p.src,progressive);
  }
});

test('long playback rechecks permission, and a denied renewal leaves the edge',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'], now:1700000000000});
  const p=new Player();
  let requests=0;
  p.open(async()=>++requests===1?result():null);
  await p.play();
  p.onloadedmetadata!();
  p.dispatchEvent(new Event('playing'));
  t.mock.timers.tick(290000);
  p.currentTime=184.5;
  p.dispatchEvent(new Event('timeupdate'));
  p.dispatchEvent(new Event('timeupdate'));
  await Promise.resolve();
  assert.equal(requests,2);
  assert.equal(p.src,progressive);
  p.onloadedmetadata!();
  assert.equal(p.currentTime,184.5);
});
