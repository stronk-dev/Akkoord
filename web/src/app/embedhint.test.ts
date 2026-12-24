import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browserOf, cookieHint, previewNote } from './embedhint.ts';

const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const EDGE = CHROME + ' Edg/131.0.0.0';
const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const FIREFOX = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const IPAD = SAFARI; // iPadOS Safari asks for the desktop site and reports itself as a Mac
const ANDROID = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

test('browserOf: families from the user agent, Brave by its own marker', () => {
  assert.equal(browserOf(CHROME), 'chrome');
  assert.equal(browserOf(CHROME, true), 'brave');
  assert.equal(browserOf(EDGE), 'edge');
  assert.equal(browserOf(SAFARI), 'safari');
  assert.equal(browserOf(FIREFOX), 'firefox');
  assert.equal(browserOf(IPHONE), 'mobile');
  assert.equal(browserOf(ANDROID, true), 'mobile');
  assert.equal(browserOf(''), 'other');
});

test('browserOf: an iPad that reports itself as a Mac is told apart by its touch points', () => {
  assert.equal(browserOf(IPAD, false, 5), 'mobile');
  assert.equal(browserOf(CHROME, true, 5), 'mobile'); // Chrome or Brave on an iPad in desktop mode
  assert.equal(browserOf(SAFARI, false, 0), 'safari'); // a Mac has no touch points
  assert.equal(browserOf(SAFARI, false, 1), 'safari');
  assert.equal(browserOf(FIREFOX), 'firefox');
});

test('the 30-second note names the cookie condition and one hint for this browser', () => {
  const brave = previewNote('brave');
  assert.match(brave, /30 seconden/);
  assert.match(brave, /cookies/);
  assert.match(brave, /Shields uit/);
  assert.doesNotMatch(brave, /Firefox|Safari/);
  assert.match(previewNote('safari'), /Voorkom volgen tussen sites/);
  assert.doesNotMatch(previewNote('mobile'), /Premium/); // a phone cannot get whole tracks at all
  for (const b of ['brave', 'safari', 'firefox', 'edge', 'chrome', 'mobile', 'other'] as const) assert.ok(cookieHint(b).length < 110, b);
});
