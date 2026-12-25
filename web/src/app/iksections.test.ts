import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ikSections, ownDoors, IK_SECTIONS } from './iksections.ts';

const lid = { signedIn: true, tier: 'lid' };

test('one list of Ik sections in one order for the phone list, the desk tabs and the avatar menu (M69)', () => {
  assert.deepEqual(IK_SECTIONS, ['agenda', 'wiebetaaldwat', 'muzikantkaart', 'uitnodigen', 'opnames', 'invalwerk', 'aantekeningen', 'instellingen']);
  assert.deepEqual(ikSections(lid, ownDoors({ own: { recordings: 0, media: 0 } })), ['agenda', 'wiebetaaldwat', 'muzikantkaart', 'uitnodigen', 'opnames', 'instellingen']);
  assert.deepEqual(ikSections(lid, ownDoors({ own: { recordings: 2, media: 0 }, deps: {}, notes_kept: 3 })), IK_SECTIONS);
});

test('Mijn opnames is a section whenever the overview offers it, empty too: the entry for a first upload on both widths', () => {
  assert.ok(ownDoors({ own: { recordings: 0, media: 0 } }).has('opnames'));
  assert.ok(!ownDoors({}).has('opnames'));
  assert.ok(!ownDoors({ notes_kept: 0 }).has('aantekeningen'));
});

test('in no band, signed out', () => {
  assert.deepEqual(ikSections({ signedIn: true, tier: 'geen' }, ownDoors({ own: { recordings: 0, media: 0 } })), ['opnames', 'instellingen']);
  assert.deepEqual(ikSections({ signedIn: true, tier: 'geen', home: true }, new Set()), ['agenda', 'wiebetaaldwat', 'muzikantkaart', 'uitnodigen', 'instellingen']);
  assert.deepEqual(ikSections({ signedIn: false }, ownDoors({ own: { recordings: 1, media: 0 }, deps: {} })), ['instellingen']);
});
