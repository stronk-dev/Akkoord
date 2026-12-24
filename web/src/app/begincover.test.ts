// W67's open point (integ-93): Begin hier's Zeg of je komt answers for the whole dagdeel in place
// (Kan / Kan niet), so where it asks it names the dates the answer covers, as Vandaag's Kom je? does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { useLanguage } from './i18n.ts';
import { coversLine } from './coverline.ts';

const nl = JSON.parse(readFileSync(new URL('../../i18n/nl.json', import.meta.url), 'utf8'));
test('the line under an in-place answer names both dates of the evening, and nothing for one date', () => {
  useLanguage('nl', nl);
  try {
    const html = coversLine([{ id: 2, kind: 'repetitie', start: '19:00', state: 'bevestigd' }, { id: 3, kind: 'optreden', start: '21:30', state: 'voorstel' }], 'bgcov');
    assert.match(html, /^<p class="bgcov small">.*Geldt voor beide: repetitie 19:00 · optreden 21:30/s);
    assert.equal(coversLine([{ id: 2, kind: 'repetitie', start: '19:00' }], 'tkcov'), '');
    assert.equal(coversLine(undefined, 'bgcov'), '');
  } finally { useLanguage('nl', null) }
});
