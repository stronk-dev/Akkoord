import { test } from 'node:test';
import assert from 'node:assert/strict';
import { convAudienceKey, audienceIcon } from './whosees.ts';

test('who reads a conversation (M54): by scope, a plein for every musician, the band by default', () => {
  assert.equal(convAudienceKey('band'), 'whoSees.band');
  assert.equal(convAudienceKey('internal'), 'whoSees.internal');
  assert.equal(convAudienceKey('aanhang'), 'whoSees.aanhang');
  assert.equal(convAudienceKey('space'), 'whoSees.space');
  assert.equal(convAudienceKey('direct'), 'whoSees.direct');
  assert.equal(convAudienceKey('private'), 'whoSees.private');
  assert.equal(convAudienceKey('band', 7), 'whoSees.plein');
  assert.equal(convAudienceKey('something-new'), 'whoSees.band');
  assert.equal(audienceIcon('whoSees.direct'), 'lock');
  assert.equal(audienceIcon('whoSees.plein'), 'people');
});
