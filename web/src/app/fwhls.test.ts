import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fwMediaURL, nativeHLS } from './fwhls.ts';

test('a short-lived grant goes to an HTTPS edge, preserving its own query', () => {
  assert.equal(fwMediaURL('https://edge.test/hls?a=1&fwjwt=old', 'new'), 'https://edge.test/hls?a=1&fwjwt=new');
  for (const raw of ['/here', 'http://edge.test', 'data:text/plain,video', 'https://me@edge.test', 'https://edge.test#secret'])
    assert.equal(fwMediaURL(raw, 'short'), '');
  assert.equal(fwMediaURL('https://edge.test', ''), '');
});

test('native HLS is detected on the player itself', () => {
  const support = (mime: string) => nativeHLS({ canPlayType: (t: string) => t === mime ? 'maybe' : '' } as HTMLVideoElement);
  assert.ok(support('application/x-mpegURL'));
  assert.ok(support('application/vnd.apple.mpegurl'));
  assert.ok(!support('video/mp4'));
});
